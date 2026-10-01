import { RULE_KINDS } from '@tajwal/contracts'
import { REASON_CODES, TAGS, USERS } from '@tajwal/seed-data'
import { beforeEach, describe, expect, it } from 'vitest'
import { seedThrough } from '../../../db/seed/index.js'
import { PERMISSION_MATRIX, ROLES, allowedPermissions } from '../../authz/matrix.js'
import { businessTables, ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate, gate.md §2 — `api/test/gates/p0/seed-idempotent.spec.ts`,
 * "`pnpm db:seed` twice → identical row counts".
 *
 * Green when P0-T14 lands (`api/db/seed/*`, the site-profile service, `pnpm db:seed`).
 *
 * A seed that is not idempotent means every developer's database drifts from every
 * other one, and no two test runs start from the same place. The failure is quiet:
 * the second run inserts a second copy of a role or a template, a rule resolves
 * against whichever copy came back first, and a number changes for a reason nobody
 * can reconstruct. Re-seeding is something people do casually — after a reset, after
 * a rebase, in CI — so it has to be safe casually.
 *
 * Row counts alone are not enough, so the second scenario asserts ids too. A seed
 * that deletes and re-inserts keeps its counts and still breaks the world: the
 * completeness report's `fix_link` (third meeting §4.3) carries a rule id, and a
 * bookmark that lands on nothing is how a report stops being acted on.
 *
 * The rest of the file asserts what spec §6 says the seed must contain, because a
 * seed that loads nothing is perfectly idempotent and perfectly useless. The golden
 * quantities come from `packages/seed-data` (the source the seed reads) and from the
 * spec — never from counting what an implementation happened to insert.
 */

/** The eight base roles, PRD §5.8 as listed in spec §1.3. */
const BASE_ROLES = [
  'super_admin',
  'project_manager',
  'site_manager',
  'site_supervisor',
  'department_head',
  'external_client_rep',
  'hr',
  'payroll_accountant',
  // Phase 1's two additions (§5.8 "eight base roles, extensible"): the customer's own
  // user list has a مدقّق داخلي who must read everything and write nothing, and a
  // مدخلة بيانات who captures identity data and decides none of it.
  'internal_auditor',
  'data_entry',
  // Phase 6's two (PD-454): the client's own delegated admin (external — invites and
  // re-verifies the client's reps) and the worker's self-service identity (staff,
  // bound to a person).
  'external_client_admin',
  'employee_self_service',
]

/** Guardrail 4 (PRD §4.4): the four ready-made profiles a new site starts from. */
const PROFILE_CODES = ['PHOSPHATE', 'MAINT', 'GOLDEN', 'SHUTDOWN']

/** The modules whose permissions phase 0 owns (spec §2.8). */
const P0_PERMISSION_MODULES = ['rules', 'iam', 'audit', 'tags']

/**
 * The sensitive fields spec §2.8 names. P0 seeds their visibility rows for the
 * entities phase 1 will create, so the authorisation matrix is complete before the
 * data exists — a matrix written after the table is a matrix written by whoever is
 * in a hurry.
 */
const SENSITIVE_FIELDS = [
  { entity: 'person', field: 'national_id' },
  { entity: 'person', field: 'ss_registered_wage' },
  { entity: 'employment_contract', field: 'pay_rate' },
]

/** Tables whose primary key is a single `id` column, for the identity fingerprint. */
const IDENTIFIED_TABLES = [
  'legal_entity',
  'role',
  'permission',
  'user_account',
  'tag',
  'reason_code',
  'rule_template',
  'rule_set',
  'rule',
  'site_profile',
  'completeness_report',
  'dry_run_report',
]

async function rowCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of await businessTables()) {
    const { rows } = await ownerPool().query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "${table}"`,
    )
    counts[table] = Number(rows[0]?.n ?? -1)
  }
  return counts
}

async function idFingerprint(): Promise<Record<string, string[]>> {
  const fingerprint: Record<string, string[]> = {}
  for (const table of IDENTIFIED_TABLES) {
    const { rows } = await ownerPool().query<{ id: string }>(
      `SELECT id FROM "${table}" ORDER BY 1`,
    )
    fingerprint[table] = rows.map((row) => row.id)
  }
  return fingerprint
}

describe('phase-0 gate · pnpm db:seed is idempotent', () => {
  it('leaves identical row counts when it runs twice', async () => {
    // **Seeded through this file's OWN phase, not the whole seed (P3-FIX-03).** `rowCounts()`
    // walks `businessTables()` — every table in the schema — and compares a re-seed against
    // ITSELF, so the later phases' entries are now `0 === 0` and this case no longer
    // incidentally proves their idempotency. That is deliberate and the coverage is not lost:
    // `gates/p1`, `gates/p2` and `gates/p3` each own their own phase's seed-idempotency gate.
    // The floor below keeps this file's own half honest — a seed that inserted nothing would
    // satisfy the equality and fail the `toBeGreaterThan(0)` loop.
    await seedThrough('p0')
    const first = await rowCounts()
    await seedThrough('p0')
    const second = await rowCounts()

    expect(second).toEqual(first)

    // A seed that inserts nothing satisfies the sentence above and none of its
    // intent, so the tables the whole phase depends on must actually be populated.
    for (const table of ['role', 'permission', 'user_account', 'rule_template', 'rule_set', 'rule']) {
      expect(first[table], `${table} should be seeded`).toBeGreaterThan(0)
    }
  })

  it('reuses every id it created rather than replacing the rows', async () => {
    await seedThrough('p0')
    const before = await idFingerprint()
    await seedThrough('p0')
    const after = await idFingerprint()

    // Deterministic ids are the whole point: a fix_link, a bookmark, a saved deep
    // link and a foreign key from another table all outlive the second run.
    expect(after).toEqual(before)
  })
})

describe('phase-0 gate · what the seed loads (spec §6)', () => {
  beforeEach(async () => {
    await seedThrough('p0')
  })

  it('leaves exactly one legal entity — the reserved «الشركة» dimension', async () => {
    const { rows } = await ownerPool().query<{ code: string; is_default: boolean }>(
      'SELECT code, is_default FROM legal_entity',
    )
    // Migration 0003 already inserted it. A seed that inserts a second one has
    // silently created a tenant nobody asked for (third meeting §2.4, PLAN in spec §1.1).
    expect(rows).toHaveLength(1)
    expect(rows[0]?.code).toBe('TAJWAL')
    expect(rows[0]?.is_default).toBe(true)
  })

  it('loads the base roles (eight, extended by phases 1 and 6), two of them external', async () => {
    const { rows } = await ownerPool().query<{ code: string; realm: string }>(
      'SELECT code, realm FROM role',
    )
    expect(rows.map((row) => row.code).toSorted()).toEqual(BASE_ROLES.toSorted())

    // §7.3: the realms are separate. The client representative is the only identity
    // that is not staff, and nothing in the seed may quietly file it as one.
    const external = rows.filter((row) => row.realm === 'external').map((row) => row.code)
    expect(external.toSorted()).toEqual(['external_client_admin', 'external_client_rep'])
  })

  it('loads the permission catalog and grants it to the roles', async () => {
    const { rows: modules } = await ownerPool().query<{ module: string }>(
      'SELECT DISTINCT module FROM permission',
    )
    for (const module of P0_PERMISSION_MODULES) {
      expect(modules.map((row) => row.module), `permissions for ${module}.*`).toContain(module)
    }

    // Named in spec §1.3 as the example of a sensitive action, and the reason the
    // API returns 422 on an activation with no reason attached (spec §2.7).
    const { rows: activate } = await ownerPool().query<{ is_sensitive: boolean }>(
      "SELECT is_sensitive FROM permission WHERE code = 'rules.rule_set.activate'",
    )
    expect(activate, 'rules.rule_set.activate should be in the catalog').toHaveLength(1)
    expect(activate[0]?.is_sensitive).toBe(true)

    // role_permission comes from the matrix (spec §6), so the assertion is that the
    // seed MATCHES the matrix — every allow has a row, and no row exists that the
    // matrix does not allow.
    //
    // Not "every role has at least one permission", which was the earlier form and
    // was wrong: the matrix denies external_client_rep all 28 P0 permissions, and
    // that is a fact about the phase rather than a seed bug. The client portal is
    // phase 6; until it exists that role has nothing in scope to be granted. An
    // assertion that a role must hold something would have been satisfied only by
    // inventing a grant, which is the opposite of what a permission matrix is for.
    const { rows: granted } = await ownerPool().query<{ role: string; permission: string }>(
      `SELECT r.code AS role, p.code AS permission
         FROM role_permission rp
         JOIN role r ON r.id = rp.role_id
         JOIN permission p ON p.id = rp.permission_id`,
    )
    const seeded = new Set(granted.map((row) => `${row.role}|${row.permission}`))
    const expected = new Set(
      PERMISSION_MATRIX.filter((row) => row.expect === 'allow').map(
        (row) => `${row.role}|${row.permission}`,
      ),
    )
    expect([...seeded].filter((pair) => !expected.has(pair)), 'granted but denied by the matrix')
      .toEqual([])
    expect([...expected].filter((pair) => !seeded.has(pair)), 'allowed by the matrix but not seeded')
      .toEqual([])

    // And the phase's own shape, stated rather than implied: every role has a surface,
    // and the external realm's is exactly one read.
    //
    // In phase 0 this line read `toEqual([])` — the client portal was phase 6 and a rep
    // could do nothing at all. Phase 1 changed that deliberately: gate.md requires a
    // client rep to read the persons of their own client, scoped, with the national id
    // hidden. The assertion is kept tight rather than relaxed to `>= 0`, because the
    // thing worth pinning is that the external surface grows ONE code at a time and
    // every one of them is in the `portals` module — the only module an external session
    // can satisfy (`EXTERNAL_PERMISSION_MODULES`).
    for (const role of ROLES) {
      const allowed = allowedPermissions(role)
      if (role === 'external_client_rep') {
        // Phase 6 grows the rep's surface by exactly three `portals.*` codes (PD-454): the
        // client sheets, the client station's act and its batch — still nothing outside `portals`.
        expect(
          allowed.toSorted(),
          'a rep reads their own client’s people and sheets, acts (singly or in a batch) at the client station, and nothing else',
        ).toEqual(['portals.client.act', 'portals.client.batch', 'portals.client.view', 'portals.person.read'])
      } else {
        expect(allowed.length, `${role} must be able to do something`).toBeGreaterThan(0)
      }
    }
  })

  it('loads the seed-data user accounts with argon2 hashes', async () => {
    const { rows } = await ownerPool().query<{
      display_name: string
      status: string
      password_hash: string | null
    }>(
      // Migration 1131 adds a reserved system actor; it is not package seed data.
      'SELECT display_name, status, password_hash FROM user_account WHERE is_system = false',
    )

    // The golden set is `packages/seed-data`'s USERS — the source the seed reads —
    // not a number someone counted after the fact.
    expect(rows.map((row) => row.display_name).toSorted()).toEqual(
      USERS.map((user) => user.name).toSorted(),
    )
    expect(rows.filter((row) => row.status === 'active')).toHaveLength(
      USERS.filter((user) => user.status === 'نشط').length,
    )

    // Manual gate step §3.1 is "log in as the seeded payroll accountant"; an account
    // with no hash cannot do that, and a hash that is not argon2 is a stack deviation
    // (CONVENTIONS §2).
    for (const row of rows) {
      expect(row.password_hash, `${row.display_name} needs a password`).toMatch(/^\$argon2/)
    }
  })

  it('loads the tag catalog, including the contract-scoped tags', async () => {
    const { rows } = await ownerPool().query<{ code: string; applies_to: string[] }>(
      'SELECT code, applies_to FROM tag',
    )
    expect(rows).toHaveLength(TAGS.length)

    // Third meeting §5.4 / PD-10: a contract is a first-class target, because a
    // person holding two concurrent contracts can be tagged differently on each.
    // «عقد» in the seed data is exactly that set.
    const contractScoped = rows.filter((row) => row.applies_to.includes('contract'))
    expect(contractScoped.length).toBe(TAGS.filter((tag) => tag.appliesTo === 'عقد').length)
    expect(contractScoped.length).toBeGreaterThan(0)
  })

  it('loads the reason codes', async () => {
    // A SUPERSET, not an equality (P1-FIX-24). `REASON_CODES` is the customer's own list
    // and this assertion is that the phase-0 seed loads all of it — but a later phase's
    // sensitive actions need vocabulary the customer never wrote down: `person_merge.
    // reason_code_id` is NOT NULL and no domain in their five is a merge, so phase 1 seeds
    // its own (`db/seed/p1/reason-codes.ts`). Asserting equality here would mean a phase
    // that added a reason code broke phase 0's gate, which is not a property anybody wants.
    // What is still falsifiable is what this row is about: every one of the customer's
    // codes is there, and none of them was dropped or renamed on the way in.
    const { rows } = await ownerPool().query<{ code: string }>('SELECT code FROM reason_code')
    const loaded = new Set(rows.map((row) => row.code))
    const missing = REASON_CODES.map((reason) => reason.code).filter((code) => !loaded.has(code))
    expect(missing, 'the seed dropped a reason code the customer gave us').toEqual([])
  })

  it('registers a rule template for every one of the twenty-four kinds', async () => {
    const { rows } = await ownerPool().query<{ kind: string }>(
      'SELECT DISTINCT kind FROM rule_template',
    )
    // PRD §3.2.8: a parameter that is not a kind is invisible to the completeness
    // check. A kind with no template is a parameter set nobody will ever be told is
    // missing — including income_tax and eos, which are unconfirmed, not absent.
    expect(rows.map((row) => row.kind).toSorted()).toEqual(RULE_KINDS.toSorted())
  })

  it('activates the system rule set v1 with one system-scope rule per kind', async () => {
    const { rows } = await ownerPool().query<{
      id: string
      version: number
      status: string
      effective_from: Date | null
      version_hash: string | null
      dry_run_report_id: string | null
      completeness_report_id: string | null
    }>(
      `SELECT id, version, status, effective_from, version_hash,
              dry_run_report_id, completeness_report_id
         FROM rule_set WHERE kind = 'system'`,
    )
    expect(rows, 'exactly one system rule set at seed time').toHaveLength(1)
    expect(rows[0]?.version).toBe(1)
    expect(rows[0]?.status).toBe('active')
    expect(rows[0]?.effective_from).not.toBeNull()
    // Guardrail 3: nothing is active without the two reports behind it.
    expect(rows[0]?.dry_run_report_id).not.toBeNull()
    expect(rows[0]?.completeness_report_id).not.toBeNull()

    const setId = rows[0]?.id ?? ''
    const { rows: kinds } = await ownerPool().query<{
      kind: string
      scope_level: number
      priority: number
      targeting: { all?: ReadonlyArray<{ attr: string; op: string; value: unknown }> }
    }>(
      'SELECT kind, scope_level, priority, targeting FROM rule WHERE rule_set_id = $1 AND archived_at IS NULL',
      [setId],
    )
    // One priority-0 floor per kind …
    expect(
      kinds
        .filter((row) => row.priority === 0)
        .map((row) => row.kind)
        .toSorted(),
    ).toEqual(RULE_KINDS.toSorted())
    // … plus PD-384's three priority-1 pay_model rules, one per non-monthly attendance type
    // (the pay model is the resolved rule's template code, never a mapping inside the run).
    const cohorts = kinds
      .filter((row) => row.priority !== 0)
      .map((row) => ({
        kind: row.kind,
        priority: row.priority,
        attendance_type: row.targeting.all?.find((clause) => clause.attr === 'attendance_type')?.value,
      }))
      .toSorted((a, b) => String(a.attendance_type).localeCompare(String(b.attendance_type)))
    expect(cohorts, 'PD-384').toEqual(
      ['شفتات', 'مقطوع', 'يوميات']
        .toSorted((a, b) => a.localeCompare(b))
        .map((attendance_type) => ({ kind: 'pay_model', priority: 1, attendance_type })),
    )
    expect(
      kinds.filter((row) => row.scope_level !== 0),
      'v1 is the floor everything else inherits from, so every rule in it is system-scope',
    ).toEqual([])
  })

  it('ships the four site profiles as drafts', async () => {
    const { rows } = await ownerPool().query<{
      code: string
      status: string
      kind: string
    }>(
      `SELECT p.code, s.status, s.kind
         FROM site_profile p JOIN rule_set s ON s.id = p.rule_set_id`,
    )
    // Guardrail 4. They are drafts because applying one to a site is phase 1's job;
    // a profile that arrived active would be a second system rule set nobody voted on.
    expect(rows.map((row) => row.code).toSorted()).toEqual(PROFILE_CODES.toSorted())
    for (const row of rows) {
      expect(row.kind, `${row.code} is a rule set of kind site_profile (spec §1.4)`).toBe(
        'site_profile',
      )
      expect(row.status, `${row.code} ships as a draft`).toBe('draft')
    }
  })

  it('attaches a completeness report and a dry-run report to v1', async () => {
    // A-9 on first login has to show a real report, not an empty state with a
    // "run it yourself" hint — the point of the screen is that the active set was
    // checked before it went active (gate.md §3.2).
    const { rows } = await ownerPool().query<{
      set_hash: string | null
      completeness_hash: string | null
      error_count: number
      dry_run_hash: string | null
      dry_run_status: string
    }>(
      `SELECT s.version_hash          AS set_hash,
              c.version_hash          AS completeness_hash,
              c.error_count           AS error_count,
              d.version_hash          AS dry_run_hash,
              d.status                AS dry_run_status
         FROM rule_set s
         JOIN completeness_report c ON c.id = s.completeness_report_id
         JOIN dry_run_report d      ON d.id = s.dry_run_report_id
        WHERE s.kind = 'system'`,
    )
    expect(rows, 'v1 should carry both reports').toHaveLength(1)
    expect(rows[0]?.error_count, 'an active set with errors should never have been activated').toBe(
      0,
    )
    expect(rows[0]?.dry_run_status).toBe('complete')
    // Both reports are bound to the hash they were computed for; a report from
    // before the last edit would otherwise authorise a set nobody checked.
    expect(rows[0]?.completeness_hash).toBe(rows[0]?.set_hash)
    expect(rows[0]?.dry_run_hash).toBe(rows[0]?.set_hash)
  })

  it('seeds field visibility for every role on the sensitive fields', async () => {
    for (const { entity, field } of SENSITIVE_FIELDS) {
      const { rows } = await ownerPool().query<{ visibility: string }>(
        `SELECT fv.visibility
           FROM field_visibility fv
          WHERE fv.entity = $1 AND fv.field = $2`,
        [entity, field],
      )
      // Complete means every role, including the ones phase 1's screens will use.
      // A missing row is an implicit "visible", which is the wrong default for a
      // national id.
      expect(rows, `${entity}.${field} needs a row per role`).toHaveLength(BASE_ROLES.length)
      expect(
        rows.filter((row) => row.visibility !== 'visible').length,
        `${entity}.${field} is visible to every role — that is not a matrix, it is an omission`,
      ).toBeGreaterThan(0)
    }
  })
})
