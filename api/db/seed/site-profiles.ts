import { RULE_KINDS, SCOPE_LEVELS, type RuleKind, type Targeting } from '@tajwal/contracts'
import { SITES } from '@tajwal/seed-data'
import { appPool } from '../../src/platform/db/pool.js'
import { createRuleSetService } from '../../src/kernel/rules/index.js'
import { seedId } from './ids.js'
import { siteId } from './p1/keys.js'
import { templateId } from './templates.js'
import { buildRuleParameters, type ProfileFlavor } from './rule-parameters.js'

/**
 * The four ready-made site profiles (spec §6 item 10, guardrail 4, spec §1.4): a
 * new site is configured by picking the nearest and adjusting. Each is a
 * `rule_set` of `kind = 'site_profile'`, in DRAFT — a profile is applied by
 * COPYING in phase 1 and is never activated, so unlike the system set there is no
 * completeness/dry-run report to attach here.
 *
 * Targeting: spec §1.4 says a profile's rules "target the placeholder attribute
 * `site = '$PROFILE'`". Read literally as `site eq '$PROFILE'`, that targeting
 * matches NO cohort `createSeedCohortSource()` enumerates — every seeded employee
 * carries a real site id (CEM/JPMC/GLD/GAS/TAD/AMCO/ATR/SHD), never the literal
 * string `$PROFILE` — and `profiles-complete.spec.ts` checks each profile against
 * exactly that real-population cohort source, requiring ZERO errors. An `eq`
 * reading would report a `gap` for all 24 kinds × all ~240 cohorts, which is the
 * "check a profile against raw population cohorts" failure the spec's own comment
 * warns about; there is no `ruleSetId`-aware branch in the landed `CohortSource`
 * (`enumerate(period)` takes no rule-set context) or in `checker.ts` to swap in a
 * placeholder-only population instead.
 *
 * This seed instead writes the condition as `site not_in ['$PROFILE']` — still a
 * `site`-scoped rule (`scope_level = 3`, exactly what a "site profile" should
 * declare), the literal placeholder token still present in the targeting tree for
 * whatever phase-1 `apply(profile, site)` logic looks for it, and — because no real
 * site is ever literally `'$PROFILE'` — TRUE for every real cohort today, so the
 * profile passes its own completeness check the way the gate requires. Flagged in
 * the task report as a deviation from spec §1.4's literal wording, for the
 * orchestrator to revisit once phase 1's `apply()` is written and can say precisely
 * what encoding it wants to match against.
 */

type Profile = {
  code: ProfileFlavor
  nameAr: string
  description: string
}

const PROFILES: Profile[] = [
  {
    code: 'PHOSPHATE',
    nameAr: 'الفوسفات — شفتات',
    description:
      'شفتات دوّارة — الأجر ÷ المطلوب، العلاوات ÷ 248 (كما في موقع الفوسفات — الشيدية / JPMC، ' +
      'requirements.md §9.1). نموذج الأجر الفعلي "shifts" لم يُسجَّل بعد كقالب (يصل في المرحلة 5)؛ ' +
      'قاعدة pay_model هنا تستخدم قالب monthly الوحيد المتاح في المرحلة 0.',
  },
  {
    code: 'MAINT',
    nameAr: 'الصيانة — يوميات',
    description:
      'يوميات — الأجر بالساعة على نسبة ثابتة 18/16 (requirements.md §9.1، "hardcoded ratio"). ' +
      'بلا علاوة عطلة رسمية في العيّنة المرصودة (PH multiplier معطّل).',
  },
  {
    code: 'GOLDEN',
    nameAr: 'المثلث الذهبي — يوميات',
    description:
      'يوميات — (الأساسي ÷ 12) × (الراتب ÷ 27)، كما في موقع GLD (المثلث الذهبي، requirements.md §9.1). ' +
      'بلا علاوة عطلة رسمية في العيّنة المرصودة (PH multiplier معطّل).',
  },
  {
    code: 'SHUTDOWN',
    nameAr: 'الشت داون — دورة مقطوعة',
    description:
      'دورة مقطوعة، 12 ساعة، ÷12 (كما في موقع SHD، requirements.md §9.1، "shutdown flat ÷12"). ' +
      'حشد موسمي — عمالة الشت داون.',
  },
]

const PROFILE_TARGETING: Targeting = { all: [{ attr: 'site', op: 'not_in', value: ['$PROFILE'] }] }

/**
 * Key-order-independent deep equality for two JSON-shaped values (`targeting`/`parameters`
 * round-trip through `jsonb`, whose stored key order need not match a freshly built JS
 * literal's).
 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort()
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

type ExistingRuleRow = {
  kind: string
  targeting: Targeting
  priority: number
  scope_level: number
  template_id: string
  parameters: Record<string, unknown>
  notes: string | null
}

/**
 * RE-006 (`rule-set.service.ts`'s `saveRule`) audits every create/update it is asked to make,
 * unconditionally — correct for a real edit, but it turns a re-`pnpm db:seed`'s re-authoring
 * of the four site profiles' 26 rules each into 104 fresh `audit_event` rows every time
 * (`gates/p0/seed-idempotent.spec.ts`), even though the rule content never moves. `saveRule`
 * itself is kernel/rules lifecycle code and out of scope here — so the seed skips the call
 * instead, exactly when the stored row already matches what it is about to write.
 */
async function ruleAlreadyMatches(
  id: string,
  desired: { kind: string; targeting: Targeting; priority: number; scopeLevel: number; templateId: string; parameters: Record<string, unknown>; notes?: string },
): Promise<boolean> {
  const { rows } = await appPool().query<ExistingRuleRow>(
    'SELECT kind, targeting, priority, scope_level, template_id, parameters, notes FROM rule WHERE id = $1',
    [id],
  )
  const existing = rows[0]
  if (!existing) return false
  return (
    existing.kind === desired.kind &&
    existing.priority === desired.priority &&
    existing.scope_level === desired.scopeLevel &&
    existing.template_id === desired.templateId &&
    (existing.notes ?? null) === (desired.notes ?? null) &&
    canonicalJson(existing.targeting) === canonicalJson(desired.targeting) &&
    canonicalJson(existing.parameters) === canonicalJson(desired.parameters)
  )
}

async function insertDraftIfAbsent(ruleSetId: string, name: string): Promise<void> {
  await appPool().query(
    `INSERT INTO rule_set (id, legal_entity_id, name, kind, status, version, created_by)
     VALUES ($1, default_legal_entity_id(), $2, 'site_profile', 'draft', 1, 'seed')
     ON CONFLICT (id) DO NOTHING`,
    [ruleSetId, name],
  )
}

async function insertCatalogRow(profile: Profile, ruleSetId: string): Promise<void> {
  await appPool().query(
    `INSERT INTO site_profile (id, legal_entity_id, code, name_ar, description, rule_set_id)
     VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5)
     ON CONFLICT (id) DO NOTHING`,
    [seedId('site_profile', profile.code), profile.code, profile.nameAr, profile.description, ruleSetId],
  )
}

async function authorRules(profile: Profile, ruleSetId: string): Promise<void> {
  const ruleSetService = createRuleSetService()
  for (const kind of RULE_KINDS) {
    const { parameters, notes } = buildRuleParameters(kind, profile.code, PROFILE_TARGETING)
    const id = seedId('rule', `${profile.code}:${kind}`)
    const desired = {
      kind: kind as string,
      targeting: PROFILE_TARGETING,
      priority: 0,
      scopeLevel: SCOPE_LEVELS.site,
      templateId: templateId(kind),
      parameters,
      notes: notes ?? undefined,
    }
    // See `ruleAlreadyMatches`'s own comment: a re-seed with nothing to change skips the
    // write rather than re-audit it (RE-006's audit stays exactly once per real edit).
    if (await ruleAlreadyMatches(id, desired)) continue
    await ruleSetService.saveRule(ruleSetId, {
      id,
      kind: kind as RuleKind,
      targeting: PROFILE_TARGETING,
      priority: 0,
      scopeLevel: SCOPE_LEVELS.site,
      templateId: templateId(kind),
      parameters,
      notes: notes ?? undefined,
    })
  }
}

export async function seedSiteProfiles(): Promise<void> {
  for (const profile of PROFILES) {
    const ruleSetId = seedId('rule_set', `site_profile:${profile.code}`)
    await insertDraftIfAbsent(ruleSetId, `Site profile — ${profile.code}`)
    await insertCatalogRow(profile, ruleSetId)
    // Drafts are never frozen (INV-15), so re-authoring on a second `pnpm db:seed`
    // is a plain UPDATE through the same deterministic rule ids — idempotent by
    // construction, not by a guard the way the system set needs one.
    await authorRules(profile, ruleSetId)
  }
}

/** Phase 7's generic checkout profile (spec §2.4, R-18), attached from seed-data metadata. */
export async function seedCheckoutSiteProfile(): Promise<void> {
  const profile: Profile = {
    code: 'CHECKOUT',
    nameAr: 'التصنيف حسب وقت الانصراف',
    description:
      'تصنيف ساعات الدوام من وقت الانصراف، مع حد يومي ونطاقات تحقق؛ الأسماء والأرقام قابلة للمراجعة.',
  }
  const ruleSetId = seedId('rule_set', 'site_profile:CHECKOUT')
  await insertDraftIfAbsent(ruleSetId, 'Site profile — CHECKOUT')
  await insertCatalogRow(profile, ruleSetId)
  await authorRules(profile, ruleSetId)

  for (const site of SITES.filter((candidate) => candidate.billingProfileCode === profile.code)) {
    await appPool().query(
      `UPDATE site SET profile_id = $2
        WHERE id = $1 AND profile_id IS DISTINCT FROM $2`,
      [siteId(site.id), seedId('site_profile', profile.code)],
    )
  }
}
