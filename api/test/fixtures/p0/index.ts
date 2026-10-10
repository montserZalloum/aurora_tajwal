import { createHash } from 'node:crypto'
import {
  RULE_KINDS,
  type Condition,
  type RuleKind,
  type ScopeLevel,
  type Targeting,
  type TargetingAttr,
  type TargetingOp,
} from '@tajwal/contracts'
import argon2 from 'argon2'
import { placeholderSha256, placeholderSizeBytes } from '../../../db/seed/p3/placeholders.js'
import { ownerPool } from '../../setup.js'
import { ensureReservedReasons, RESERVED_REASON_DEFINITIONS } from '../../../src/kernel/audit/reserved-reasons.js'
import { SENSITIVE_PERMISSIONS } from '../../authz/matrix.js'

/** The sensitive set, as the matrix declares it — the single source (see seedUser below). */
const SENSITIVE = new Set<string>(SENSITIVE_PERMISSIONS)

/**
 * Phase-0 gate fixtures.
 *
 * Every gate spec builds its world through these, for one reason: the scenarios in
 * gate.md overlap heavily — most of them need a template registry, a draft set, some
 * rules and a person — and if each spec seeds its own the specs stop agreeing about
 * what "a rule set" is long before the implementation does.
 *
 * Ids are deterministic and readable (`01RULE_______________0001`) so a failing
 * assertion names something a person can grep for, and so two fixtures never collide
 * by accident. They are ULID-shaped (26 chars, Crockford base32) because the trace id
 * carries its partition key in its time prefix (spec §2.3) and the columns are sized
 * for it.
 */

const BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A deterministic, readable, ULID-shaped id: `prefix` padded out to 26 characters. */
/** `length` Crockford base32 characters of sha256(`text`) — a stable, collision-resistant id body. */
function digest32(text: string, length: number): string {
  const bytes = createHash('sha256').update(text).digest()
  let out = ''
  for (let index = 0; out.length < length; index += 1) out += BASE32[bytes[index]! % 32]
  return out
}

export function fixtureId(prefix: string, n = 1): string {
  const head = prefix.toUpperCase().replaceAll(/[^0-9A-HJKMNP-TV-Z]/g, '0')
  const tail = String(n).padStart(4, '0').replaceAll(/[^0-9]/g, '0')
  const filler = BASE32[0]!.repeat(Math.max(0, 26 - head.length - tail.length))
  return (head + filler + tail).slice(0, 26)
}

// --------------------------------------------------------------- templates

export type SeededTemplate = { id: string; kind: RuleKind; code: string; version: number }

/**
 * One template per kind, each with a parameter schema whose every field has a
 * default (guardrail 1). `pay_model.monthly` is the only one with a real
 * implementation key in P0; the rest resolve to NotImplementedTemplate.
 */
export async function seedTemplates(): Promise<Map<RuleKind, SeededTemplate>> {
  const seeded = new Map<RuleKind, SeededTemplate>()
  for (const [index, kind] of RULE_KINDS.entries()) {
    const code = kind === 'pay_model' ? 'monthly' : 'default'
    const id = fixtureId(`TPL${kind.replaceAll('_', '')}`, index + 1)
    const implementationKey =
      kind === 'pay_model' ? 'pay_model.monthly' : 'NotImplementedTemplate'
    await ownerPool().query(
      `INSERT INTO rule_template
         (id, kind, code, name_ar, template_version, parameter_schema, implementation_key)
       VALUES ($1, $2, $3, $4, 1, $5::jsonb, $6)
       ON CONFLICT (kind, code, template_version) DO NOTHING`,
      [id, kind, code, kind, JSON.stringify(defaultSchemaFor(kind)), implementationKey],
    )
    seeded.set(kind, { id, kind, code, version: 1 })
  }
  return seeded
}

/**
 * A JSON-Schema-shaped parameter schema in which every field carries a default
 * (guardrail 1: a rule set is never partially specified).
 *
 * These stand in for the real per-kind Zod schemas P0-T08 ships in
 * packages/contracts/src/rules/templates/. They carry the parameters the gate specs
 * actually set, so that `additionalProperties: false` means something: a spec that
 * stores a parameter no schema knows about is a spec that will break the day the
 * real schemas are enforced, and it should break here instead.
 */
export function defaultSchemaFor(kind: RuleKind): Record<string, unknown> {
  const properties: Record<string, unknown> = {
    enabled: { type: 'boolean', default: true },
  }

  switch (kind) {
    case 'pay_model':
      properties.salary = { type: 'string', default: '600.0000' }
      properties.denominator_hours_per_day = { type: 'integer', default: 8 }
      break
    // The multipliers are a single rate applied to a bucket of hours (PRD §4.3).
    case 'ph_multiplier':
    case 'rest_day_multiplier':
      properties.multiplier = { type: 'string', default: '1.5000' }
      break
    // BR-3 / INV-16: the pair the completeness check compares. premium must not be
    // greater than basic — an overtime hour that costs less than a basic hour is
    // almost always a misconfiguration, and the check has to be able to see both.
    case 'ot_rule':
      // Equal by default — see packages/contracts/src/rules/templates/ot_rule.ts.
      // A template whose own defaults trip BR-3 cannot be activated at all.
      properties.basic_denominator = { type: 'string', default: '1.0000' }
      properties.premium_denominator = { type: 'string', default: '1.0000' }
      properties.basic_hourly = { type: 'string', default: '1.0000' }
      properties.premium_flat_hourly = { type: 'string', default: '1.7500' }
      break
    case 'rest_proration':
      properties.min_qualifying_days = { type: 'integer', default: 0 }
      break
    case 'holiday_allowance':
      properties.bonus_multiplier = { type: 'string', default: '1.0000' }
      break
    default:
      break
  }

  return {
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  }
}

/** Registers a second version of a template — used by the template-snapshot gate. */
export async function seedTemplateVersion(
  base: SeededTemplate,
  version: number,
  extraProperty: string,
): Promise<SeededTemplate> {
  const id = fixtureId(`TPLV${version}${base.kind.replaceAll('_', '')}`, version)
  const schema = defaultSchemaFor(base.kind) as {
    properties: Record<string, unknown>
    required: string[]
  }
  // A NEW template version adds an OPTIONAL parameter: it carries a default, so an
  // activated set resolving against v1 keeps resolving unchanged, and a draft may
  // adopt v2 without restating anything.
  schema.properties[extraProperty] = { type: 'string', default: '0.0000' }
  await ownerPool().query(
    `INSERT INTO rule_template
       (id, kind, code, name_ar, template_version, parameter_schema, implementation_key,
        supersedes_template_id)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
    [
      id,
      base.kind,
      base.code,
      base.kind,
      version,
      JSON.stringify(schema),
      base.kind === 'pay_model' ? 'pay_model.monthly' : 'NotImplementedTemplate',
      base.id,
    ],
  )
  return { id, kind: base.kind, code: base.code, version }
}

// --------------------------------------------------------------- rule sets

export type RuleSpec = {
  id?: string
  kind: RuleKind
  targeting: Targeting
  priority?: number
  scopeLevel: ScopeLevel
  templateId: string
  parameters?: Record<string, unknown>
}

export type SeedRuleSetOptions = {
  id?: string
  name?: string
  version?: number
  kind?: 'system' | 'site_profile'
  versionHash?: string
  createdBy?: string
  rules?: RuleSpec[]
  /** RE-013: the ancestor this draft was forked from, for the stale-fork gate specs. */
  forkedFromId?: string
}

/** A draft rule set with its rules. Drafts are editable; the freeze starts at activation. */
export async function seedDraftRuleSet(options: SeedRuleSetOptions = {}): Promise<{
  id: string
  ruleIds: string[]
}> {
  const id = options.id ?? fixtureId('SET', options.version ?? 1)
  await ownerPool().query(
    `INSERT INTO rule_set (id, name, kind, status, version, version_hash, created_by, forked_from_id)
     VALUES ($1, $2, $3, 'draft', $4, $5, $6, $7)`,
    [
      id,
      options.name ?? `system v${options.version ?? 1}`,
      options.kind ?? 'system',
      options.version ?? 1,
      options.versionHash ?? `hash-v${options.version ?? 1}`,
      options.createdBy ?? 'author',
      options.forkedFromId ?? null,
    ],
  )
  const ruleIds: string[] = []
  for (const [index, rule] of (options.rules ?? []).entries()) {
    const ruleId = rule.id ?? fixtureId(`RULE${rule.kind.replaceAll('_', '').slice(0, 8)}`, index + 1)
    await ownerPool().query(
      `INSERT INTO rule (id, rule_set_id, kind, targeting, priority, scope_level, template_id, parameters)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::jsonb)`,
      [
        ruleId,
        id,
        rule.kind,
        JSON.stringify(rule.targeting),
        rule.priority ?? 0,
        rule.scopeLevel,
        rule.templateId,
        JSON.stringify(rule.parameters ?? {}),
      ],
    )
    ruleIds.push(ruleId)
  }
  return { id, ruleIds }
}

/**
 * Activates a seeded draft the way activate() will: a dry-run report first, then the
 * lifecycle columns. Written as raw SQL rather than through the service so the gate
 * specs for OTHER concerns do not depend on P0-T13 having landed.
 */
export async function activateSeededRuleSet(
  ruleSetId: string,
  options: { by?: string; effectiveFrom?: string; versionHash?: string } = {},
): Promise<{ dryRunReportId: string }> {
  const dryRunReportId = fixtureId('DRYRUN', Number(ruleSetId.slice(-4)) || 1)
  const hash = options.versionHash ?? `hash-${ruleSetId.slice(-4)}`
  await ownerPool().query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status)
     VALUES ($1, $2, $3, '2026-05', $4, 'complete')
     ON CONFLICT (id) DO NOTHING`,
    [dryRunReportId, ruleSetId, hash, options.by ?? 'activator'],
  )
  await ownerPool().query(
    `UPDATE rule_set
        SET status = 'active', effective_from = $2::date,
            activated_by = $3, activated_at = now(), dry_run_report_id = $4
      WHERE id = $1`,
    [ruleSetId, options.effectiveFrom ?? '2026-01-01', options.by ?? 'activator', dryRunReportId],
  )
  return { dryRunReportId }
}

// ------------------------------------------------------------------- targeting

/** `{ all: [ { attr, op, value } ] }` — the common single-condition shape. */
export function target(attr: TargetingAttr, op: TargetingOp, value: Condition['value']): Targeting {
  return { all: [condition(attr, op, value)] }
}

export function condition(
  attr: TargetingAttr,
  op: TargetingOp,
  value: Condition['value'],
): Condition {
  return { attr, op, value }
}

// ------------------------------------------------------------------- identity

export type SeedUserOptions = {
  id?: string
  realm?: 'staff' | 'external'
  login?: string
  roles?: Array<{ code: string; permissions: string[] }>
  scopes?: Array<{ kind: string; ref: string }>
  status?: 'invited' | 'active' | 'suspended' | 'deactivated'
  passwordHash?: string
  /**
   * A plaintext password, hashed here with argon2 — the same way the seed and the
   * login path do it. Tests that go through HTTP need an account they can actually
   * log in as, and hand-writing an argon2 hash into a spec is how a spec ends up
   * asserting against a hash nobody can reproduce.
   */
  password?: string
}

/** An account with dated role grants, permissions and data scopes. */
/**
 * Distinguishes accounts seeded without an explicit id. The default used to be a
 * single fixed id, so a second `seedUser()` in one test collided on the primary key
 * — and the failure surfaced as whatever the second caller was actually testing.
 */
let seededUsers = 0

export async function seedUser(options: SeedUserOptions = {}): Promise<{
  id: string
  login: string
  roleIds: string[]
}> {
  seededUsers += 1
  const login = options.login ?? `user-${String(seededUsers).padStart(4, '0')}`
  const id = options.id ?? fixtureId(`USER${login.replaceAll(/[^0-9A-Za-z]/g, '')}`, seededUsers)
  const realm = options.realm ?? 'staff'
  await ownerPool().query(
    `INSERT INTO user_account (id, realm, login, display_name, status, password_hash, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'seed')`,
    [
      id,
      realm,
      login,
      login,
      options.status ?? 'active',
      options.passwordHash ?? (options.password ? await argon2.hash(options.password) : null),
    ],
  )

  const roleIds: string[] = []
  for (const [index, role] of (options.roles ?? []).entries()) {
    const roleId = fixtureId(`ROLE${role.code.replaceAll('_', '').slice(0, 10)}`, index + 1)
    await ownerPool().query(
      `INSERT INTO role (id, code, name_ar, realm, is_system)
       VALUES ($1, $2, $2, $3, true) ON CONFLICT (code) DO NOTHING`,
      [roleId, role.code, realm],
    )
    const { rows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM role WHERE code = $1',
      [role.code],
    )
    const actualRoleId = rows[0]?.id ?? roleId
    roleIds.push(actualRoleId)

    for (const [p, code] of role.permissions.entries()) {
      const [module = '', entity = '', action = ''] = code.split('.')
      // The id is derived from a DIGEST of the whole code, never its first ten characters:
      // `attendance.attendance_record.manage` and `attendance.adjustment.create` share
      // «attendance», so two subset roles seeding them at the same index collided on
      // `permission_pkey` with different codes (found by sub-wave D's `asStaffWith`, 7 Sep 2026).
      const permissionId = fixtureId(`PERM${createHash('sha256').update(code).digest('hex').slice(0, 18)}`, p + 1)
      await ownerPool().query(
        `INSERT INTO permission (id, code, module, entity, action, is_sensitive)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (code) DO NOTHING`,
        // `is_sensitive` is read from the matrix, not inferred from the action verb.
        // It used to be `action === 'activate' || action === 'approve'`, which was true
        // of phase 0's two sensitive codes by coincidence of their names. Phase 1's are
        // `execute`, `close`, `amend`, `grant_role`, `set_scope`, `set_field_visibility`
        // and `offboard` — none of which that guess catches, so every spec seeding
        // through this fixture would have exercised the reason-optional path against a
        // permission the matrix calls sensitive.
        [permissionId, code, module, entity, action, SENSITIVE.has(code)],
      )
      const { rows: pr } = await ownerPool().query<{ id: string }>(
        'SELECT id FROM permission WHERE code = $1',
        [code],
      )
      await ownerPool().query(
        `INSERT INTO role_permission (role_id, permission_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [actualRoleId, pr[0]?.id],
      )
    }

    await ownerPool().query(
      `INSERT INTO user_role (id, user_account_id, role_id, granted_by, valid_from)
       VALUES ($1, $2, $3, 'seed', DATE '2020-01-01')`,
      // The row id carries the per-process call counter as well as the account id's
      // tail: two accounts whose ids end in the same four characters (P6-T02-A found
      // `seedExternalRepFixture`'s fixed `…0001` colliding with the first default id) used
      // to compute the same `user_role` id and the second INSERT died on the primary key.
      [fixtureId(`UR${seededUsers}X${id.slice(-4)}`, index + 1), id, actualRoleId],
    )
  }

  for (const [index, scope] of (options.scopes ?? []).entries()) {
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, $3, $4, 'seed', DATE '2020-01-01')`,
      [fixtureId(`DS${seededUsers}X${id.slice(-4)}`, index + 1), id, scope.kind, scope.ref],
    )
  }

  return { id, login, roleIds }
}

// --------------------------------------------------------------- reason codes

export async function seedReasonCode(
  options: { domain?: string; code?: string; requiresNote?: boolean; legalEntityId?: string } = {},
): Promise<string> {
  // `code` remains a fixture-local id key so existing callers keep stable ids; it is not stored.
  const code = options.code ?? 'ADJ'
  const reserved = RESERVED_REASON_DEFINITIONS.find((reason) => reason.code === code)
  const domain = options.domain ?? reserved?.domain ?? 'payroll'
  const { rows: defaultEntities } = await ownerPool().query<{ id: string }>(
    'SELECT id FROM legal_entity WHERE is_default',
  )
  const defaultEntityId = defaultEntities[0]?.id
  const entityId = options.legalEntityId ?? defaultEntityId
  if (!entityId) throw new Error('seedReasonCode: no legal entity is available')
  if (reserved && domain === reserved.domain) {
    if (options.requiresNote !== undefined && options.requiresNote !== reserved.requiresNote) {
      throw new Error(`seedReasonCode: ${reserved.key} has a fixed requires_note value`)
    }
    await ensureReservedReasons(ownerPool(), entityId)
    const { rows } = await ownerPool().query<{ id: string }>(
      'SELECT id FROM reason_code WHERE legal_entity_id = $1 AND domain = $2 AND system_key = $3',
      [entityId, domain, reserved.key],
    )
    if (!rows[0]) throw new Error(`seedReasonCode: reserved reason ${reserved.key} is unavailable for ${entityId}`)
    return rows[0].id
  }
  const natural = `RSN${domain.replaceAll('_', '')}${(options.code ?? 'ADJ').replaceAll('_', '')}`
  // PD-571: `fixtureId` keeps 22 characters of the prefix, so a long domain truncated the
  // CODE away — every `overtime_authorization` code became RSN0VERT0MEA0TH0R0ZAT00N…
  // and the second one raised 23505 on the primary key (grace-vs-discretion hit the same
  // with `attendance_discretion`). A prefix that would be cut is replaced by a digest of
  // (domain, code); one that fits keeps the id it always had.
  const idMaterial = entityId === defaultEntityId ? `${domain}|${code}` : `${entityId}|${domain}|${code}`
  const id = natural.length <= 22 && entityId === defaultEntityId
    ? fixtureId(natural, 1)
    : fixtureId(`RSN${digest32(idMaterial, 19)}`, 1)
  const labels: Record<string, string> = {
    payroll: 'الرواتب', attendance_correction: 'تصحيح الدوام', workflow: 'سير العمل',
    close: 'الإقفال', migration: 'الترحيل', billing: 'الفوترة',
    overtime_authorization: 'الإضافي', rules: 'القواعد', ss: 'الضمان الاجتماعي', advance: 'السلف',
  }
  const serial = Number.parseInt(createHash('sha256').update(`${domain}|${code}`).digest('hex').slice(0, 8), 16) % 100_000_000
  const nameAr = `سبب تجريبي لقائمة ${labels[domain] ?? 'الأسباب'} رقم ${serial.toLocaleString('ar')}`
  await ownerPool().query(
    `INSERT INTO reason_code (id, legal_entity_id, domain, name_ar, requires_note)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [id, entityId, domain, nameAr, options.requiresNote ?? false],
  )
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM reason_code WHERE id = $1 OR (
       legal_entity_id = $2 AND domain = $3 AND retired_at IS NULL
       AND lower(btrim(name_ar)) = lower(btrim($4))
     ) ORDER BY (id = $1) DESC LIMIT 1`,
    [id, entityId, domain, nameAr],
  )
  if (!rows[0]) throw new Error(`seedReasonCode: could not find the inserted or same-name ${domain} reason`)
  return rows[0].id
}

// ------------------------------------------------------- sessions and access
//
// Added after the first wave of gate specs: three of them hand-rolled the same
// `session` INSERT and two hand-rolled the same `field_visibility` INSERT. Local
// copies of a fixture are how two specs quietly stop agreeing about what a session
// is. The specs written before these existed still carry their own helpers; the
// P0-T07 brief consolidates them.

/** An open, unexpired session. `buildScopeContext()` is the only route to a Principal. */
let seededSessions = 0

export async function seedSession(
  userAccountId: string,
  options: { realm?: 'staff' | 'external'; expiresInHours?: number; revoked?: boolean } = {},
): Promise<string> {
  // A per-process counter beside the account id's tail: two accounts ending in the
  // same four characters (a fixed-id external rep and the first default staff id both
  // end `…0001`) used to mint the same session id — P6-T02-C found it.
  seededSessions += 1
  const id = fixtureId(`SESS${seededSessions}X${userAccountId.slice(-4)}`, 1)
  await ownerPool().query(
    `INSERT INTO session (id, user_account_id, realm, expires_at, revoked_at)
     VALUES ($1, $2, $3, now() + make_interval(hours => $4), $5)`,
    [
      id,
      userAccountId,
      options.realm ?? 'staff',
      options.expiresInHours ?? 12,
      options.revoked ? new Date().toISOString() : null,
    ],
  )
  return id
}

export type FieldVisibilityRow = {
  roleId: string
  entity: string
  field: string
  visibility: 'visible' | 'masked' | 'hidden'
}

export async function seedFieldVisibility(rows: readonly FieldVisibilityRow[]): Promise<void> {
  for (const row of rows) {
    await ownerPool().query(
      `INSERT INTO field_visibility (role_id, entity, field, visibility)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (role_id, entity, field) DO UPDATE SET visibility = EXCLUDED.visibility`,
      [row.roleId, row.entity, row.field, row.visibility],
    )
  }
}

/**
 * A dated grant that has already expired. Role grants and data scopes expire on
 * their own rather than being revoked by someone remembering to revoke them
 * (migration 0005), so "yesterday's cover arrangement is gone today" has to be
 * testable without waiting a day.
 */
export async function seedExpiredScope(
  userAccountId: string,
  scope: { kind: string; ref: string },
): Promise<void> {
  await ownerPool().query(
    `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from, valid_to)
     VALUES ($1, $2, $3, $4, 'seed', DATE '2020-01-01', DATE '2020-06-01')`,
    [fixtureId(`DSEXP${userAccountId.slice(-4)}`, 1), userAccountId, scope.kind, scope.ref],
  )
}

// --------------------------------------------------------------- dry runs
//
// activateSeededRuleSet() writes a dry-run report AND flips the set to active. Every
// "activation is blocked because …" scenario needs the first half without the second,
// which is exactly the state a real draft is in between `pnpm dry-run` and `activate`.

export async function attachDryRunReport(
  ruleSetId: string,
  options: { by?: string; versionHash?: string; period?: string; rows?: unknown[] } = {},
): Promise<string> {
  const id = fixtureId(`DRAFTRUN${ruleSetId.slice(-4)}`, 1)
  const rows = options.rows ?? []
  await ownerPool().query(
    `INSERT INTO dry_run_report (id, rule_set_id, version_hash, period, ran_by, status, row_count, rows)
     SELECT $1, id, COALESCE($3, version_hash), $4, $5, 'complete', $6, $7::jsonb
       FROM rule_set WHERE id = $2`,
    [
      id,
      ruleSetId,
      options.versionHash ?? null,
      options.period ?? '2026-05',
      options.by ?? 'author',
      rows.length,
      JSON.stringify(rows),
    ],
  )
  return id
}

export async function attachCompletenessReport(
  ruleSetId: string,
  options: { by?: string; versionHash?: string; rows?: unknown[]; errorCount?: number } = {},
): Promise<string> {
  const id = fixtureId(`CMPL${ruleSetId.slice(-4)}`, 1)
  const rows = options.rows ?? []
  await ownerPool().query(
    `INSERT INTO completeness_report
       (id, rule_set_id, version_hash, ran_by, error_count, warning_count, rows)
     SELECT $1, id, COALESCE($3, version_hash), $4, $5, 0, $6::jsonb
       FROM rule_set WHERE id = $2`,
    [
      id,
      ruleSetId,
      options.versionHash ?? null,
      options.by ?? 'author',
      options.errorCount ?? 0,
      JSON.stringify(rows),
    ],
  )
  return id
}

// --------------------------------------------------------------- stored objects
//
// `stored_object` is migration 0008's, so the builder lives here even though its
// heaviest callers are phase 3's — an import batch's source file, an overtime
// authorisation's PDF. It was written twice before this existed: inline inside p1's
// `seedDocumentFixture`, which could not be reused because it also writes a
// `person_document` and therefore a `person`; and again inside
// `gates/p1/onboarding.spec.ts`'s fake ObjectStore, which hashes REAL bytes and is
// therefore a different thing wearing the same SQL (left alone deliberately — it is a
// landed green test, and its digest is the property it asserts).

export type StoredObjectFixture = {
  key: string
  bucket: string
  sha256: string
  sizeBytes: number
}

export type SeedStoredObjectOptions = {
  /** The PRIMARY KEY — a storage PATH the object store would go and look for, not an id. */
  key?: string
  bucket?: string
  contentType?: string
  /** The one nullable column on the table. Left NULL rather than invented. */
  originalName?: string | null
  uploadedBy?: string
  sizeBytes?: number
}

/**
 * One `stored_object` row — the ledger entry saying a file is out on the volume (PD-2:
 * no MinIO on a single VPS, so `ObjectStore` writes to a disk separate from the
 * database's and this table is what records that it did).
 *
 * **The constraints it satisfies**, all from `0008_platform.sql:43-53`:
 *
 *   · `key` is the PRIMARY KEY, and it is a storage PATH rather than an opaque id (the
 *     same reading `db/seed/p3/keys.ts:70-75` takes). The INSERT is
 *     `ON CONFLICT (key) DO NOTHING`, so a second call for one key is free and the two
 *     callers agree about what that key holds.
 *   · `bucket`, `sha256`, `size_bytes`, `content_type` and `uploaded_by` are all NOT
 *     NULL; `original_name` is the only nullable one.
 *   · `size_bytes` is `BIGINT NOT NULL CHECK (size_bytes >= 0)` — the table's one CHECK.
 *     A caller passing a negative size gets `23514`, which is a fixture error and is
 *     therefore the caller's to fix, not something to be clamped away here.
 *   · `legal_entity_id` is NOT NULL `DEFAULT default_legal_entity_id()`, and is left to
 *     that default. The function is `SELECT id FROM legal_entity WHERE is_default`
 *     (`0003_legal_entity.sql:33-35`) — the same row `p1`'s `defaultLegalEntityId()`
 *     reads, so naming the column explicitly would only be a second way to say it.
 *
 * The digest comes from `db/seed/p3/placeholders.ts` rather than from a third scheme of
 * its own: a real hash function over a FABRICATED identity string, never real bytes and
 * never `Math.random()`, so it is identical on every run. The
 * `tajwal-fixture:stored-object:` prefix is this family's own, which is what keeps it out
 * of the import and overtime-authorisation placeholders' digest space. `sizeBytes` goes
 * through the same module's `placeholderSizeBytes`; a fixture object has no unit to be
 * marginal in, so the marginal cost is 0 and the base is the 1024 `seedDocumentFixture`
 * has written since it was authored — the extraction moves no number.
 *
 * The row is read back rather than echoed from the arguments. With `DO NOTHING` an
 * echoed return would describe a row the database may not hold — a caller reusing a key
 * would be handed the digest it asked for and the database would hold the first
 * caller's. `size_bytes` is BIGINT, so it arrives as a STRING (`platform/db/pool.ts:29`
 * sets an INT8 type parser) and is converted here.
 */
let seededStoredObjects = 0

export async function seedStoredObjectFixture(
  options: SeedStoredObjectOptions = {},
): Promise<StoredObjectFixture> {
  const bucket = options.bucket ?? 'fixture-objects'
  seededStoredObjects += 1
  // The default key is UNIQUE PER CALL, following `seedUserFixture`'s `seededUsers`
  // counter (line 288). A constant default plus `ON CONFLICT (key) DO NOTHING` means two
  // callers that differ only in `contentType` or `sizeBytes` silently share ONE row, and
  // the second is handed the first's values by the read-back below — which is precisely
  // the case `inv-21` and `authorisation-document-required` need, since an authorisation
  // and its revocation are two documents in one test. `stored_object.key` is the PRIMARY
  // KEY (0008:44), so the collision is silent rather than loud.
  const key = options.key ?? `${bucket}/fixture-object-${String(seededStoredObjects).padStart(4, '0')}`
  const sizeBytes = options.sizeBytes ?? placeholderSizeBytes(1024, 0, 0)

  await ownerPool().query(
    `INSERT INTO stored_object
       (key, bucket, sha256, size_bytes, content_type, original_name, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (key) DO NOTHING`,
    [
      key,
      bucket,
      placeholderSha256(`tajwal-fixture:stored-object:${bucket}:${key}`),
      sizeBytes,
      options.contentType ?? 'application/pdf',
      options.originalName ?? null,
      options.uploadedBy ?? 'fixture',
    ],
  )

  const { rows } = await ownerPool().query<{
    bucket: string
    sha256: string
    size_bytes: string
  }>('SELECT bucket, sha256, size_bytes FROM stored_object WHERE key = $1', [key])
  const stored = rows[0]
  if (!stored) throw new Error(`seedStoredObjectFixture: no stored_object row for key ${key}`)
  return {
    key,
    bucket: stored.bucket,
    sha256: stored.sha256,
    sizeBytes: Number(stored.size_bytes),
  }
}
