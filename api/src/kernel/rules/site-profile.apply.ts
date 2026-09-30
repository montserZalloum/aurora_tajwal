import {
  DOMAIN_ERROR_CODES,
  DomainError,
  conditionsOf,
  type Condition,
  type Group,
  type Node,
  type Targeting,
} from '@tajwal/contracts'
import { inTransaction } from '../../platform/db/tx.js'
import { today } from '../../platform/time.js'
import { createAuditWriter } from '../audit/index.js'
import { createRuleSetService } from './index.js'

/**
 * `site_profile.apply(profile, site)` — phase 0's deferred endpoint (phase-1 spec §2.7,
 * PRD §4.4 guardrail 4), landed here because a site profile IS a rule set (spec §1.4)
 * and what `apply()` produces is a rule set too. The declaration lived at the end of
 * `kernel/identity/onboarding/index.ts` while `site` did not exist; that file now
 * re-exports these four names so the gate spec's one import keeps resolving.
 *
 * Guardrail 4 exists so that «a new site is configured by picking the nearest and
 * adjusting, not by filling forty fields from blank». Everything below is that sentence
 * and nothing more: the profile's rules are COPIED into a successor draft of the ACTIVE
 * SYSTEM SET, each one retargeted onto the real site, and then the call STOPS. The
 * completeness check, the dry run and the second pair of eyes happen afterwards through
 * the ordinary services (`createCompletenessChecker`, `createDryRunner`,
 * `createActivationService`), with the ordinary guardrails. An apply that shipped its own
 * activation path would be a way around INV-15, which is exactly what a shortcut into
 * production looks like from the inside.
 */

/**
 * The placeholder token a site profile's rules carry instead of a real site. Phase 0's
 * seed writes it as the VALUE of a `site` condition; `apply()` finds a profile's rules by
 * this token and by nothing else.
 */
export const PROFILE_SITE_TOKEN = '$PROFILE'

/** What `siteProfileApply` produced. A-9 lists the draft; A-12 runs the check on it. */
export type SiteProfileApplication = {
  /** The successor DRAFT of the active system rule set the rules were copied into. */
  ruleSetId: string
  siteId: string
  /**
   * How many copied rules had their placeholder condition rewritten. Zero is a FAILURE,
   * never a quiet success: a profile that retargets nothing has just been copied
   * estate-wide (see the note on `retargetProfileTargeting`), so the apply is refused
   * before it writes anything rather than returning a zero somebody has to notice.
   */
  retargetedRuleCount: number
}

/** Does this condition's value carry the placeholder, under any operator? */
function carriesToken(value: Condition['value']): boolean {
  if (Array.isArray(value)) return value.some((entry) => entry === PROFILE_SITE_TOKEN)
  return value === PROFILE_SITE_TOKEN
}

/** Does any condition anywhere in the tree carry it? The count `apply()` reports. */
function carriesProfileToken(targeting: Targeting): boolean {
  return conditionsOf(targeting).some((condition) => carriesToken(condition.value))
}

function isGroup(node: Node): node is Group {
  return 'all' in node || 'any' in node || 'not' in node
}

function retargetNode(node: Node, siteId: string): Node {
  if (isGroup(node)) return retargetGroup(node, siteId)
  // THE WHOLE CONDITION is replaced — not the operator flipped, not a narrowing
  // condition added beside it. `not_in ['$PROFILE']` and `eq '$PROFILE'` are the same
  // statement ("wherever this profile is meant to land") written two ways, and both
  // become the same one thing: this site, and only this site.
  if (carriesToken(node.value)) return { attr: 'site', op: 'eq', value: siteId }
  // Untouched, but COPIED: the profile's own row is read once and applied many times,
  // and a tree that shared array values with its source would let the second
  // application see the first one's edits.
  return structuredClone(node)
}

function retargetGroup(group: Group, siteId: string): Group {
  if ('all' in group) return { all: group.all.map((child) => retargetNode(child, siteId)) }
  if ('any' in group) return { any: group.any.map((child) => retargetNode(child, siteId)) }
  return { not: retargetNode(group.not, siteId) }
}

/**
 * Rewrites one rule's targeting for a real site, and the single easiest thing in this
 * phase to get wrong.
 *
 * Spec §1.4 says a profile's rules "target the placeholder attribute `site = '$PROFILE'`".
 * THE SHIPPED SEED DOES NOT WRITE THAT. PD-32: `api/db/seed/site-profiles.ts` writes
 * `{ all: [{ attr: 'site', op: 'not_in', value: ['$PROFILE'] }] }`, because read as `eq`
 * the condition matches no cohort the completeness check enumerates — every seeded person
 * carries a real site id — and all four shipped profiles would fail their own
 * completeness check with a gap on every kind, while gate.md requires the opposite.
 *
 * So the rule is: find the condition by the `$PROFILE` TOKEN in its value, whatever the
 * operator, wherever it sits in the (nested) targeting tree, and REPLACE THE WHOLE
 * CONDITION with `{ attr: 'site', op: 'eq', value: <siteId> }`.
 *
 * What happens if this is written as a search for `op === 'eq'`: nothing matches, the
 * successor draft carries `site not_in ['$PROFILE']` unchanged, and because no real site
 * is ever literally `'$PROFILE'` that condition is TRUE FOR EVERY SITE. The copied rules
 * are site-scoped (`scope_level = 3`), so they would outrank the system rules for the
 * whole estate. Completeness would pass, the dry run would look plausible, and the first
 * activation would retarget every site in the company to one client's profile.
 *
 * Every OTHER condition survives untouched. «Pick the nearest and adjust» means a profile
 * refined by hand before it is applied — «شفتات only», «not this grade» — arrives at the
 * site with those refinements intact; a helper that appended `site eq X` to whatever it
 * was handed would also silently retarget a rule an author had deliberately scoped
 * somewhere else. The input is never modified in place.
 */
export function retargetProfileTargeting(targeting: Targeting, siteId: string): Targeting {
  return retargetGroup(targeting, siteId)
}

function reasonRequired(profileRuleSetId: string, siteId: string): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ReasonRequired,
    status: 422,
    messageAr: 'سبب إسقاط نموذج الموقع إلزامي (§2.7) — لم يُنشأ أي مسودة',
    messageEn:
      `applying a site profile is a sensitive action (spec §2.7) and requires a reason; ` +
      `nothing was written for profile ${profileRuleSetId} onto site ${siteId}`,
    details: { profile_rule_set_id: profileRuleSetId, site_id: siteId },
  })
}

function validationFailed(
  path: string,
  code: string,
  messageEn: string,
  messageAr: string,
  details: Record<string, unknown>,
): DomainError {
  return new DomainError({
    code: DOMAIN_ERROR_CODES.ValidationFailed,
    status: 422,
    messageAr,
    messageEn,
    details: { fields: [{ path, code, message_en: messageEn, message_ar: messageAr }], ...details },
  })
}

/**
 * `POST /site-profiles/{id}/apply {site_id}` (spec §2.7, §4).
 *
 * Sensitive and audited: a blank reason is refused with 422 `ReasonRequired` (PD-44) —
 * the same refusal every other sensitive action gets — and the successful call leaves one
 * `audit_event(action = 'apply')` saying which profile went onto which site, how many
 * rules were retargeted, and why.
 *
 * Order matters here and is deliberate. Everything that can refuse this call is checked
 * BEFORE the fork, so a refusal leaves no half-built draft behind for somebody to find
 * later and activate. The whole write — the fork, the twenty-odd copied rules, the audit
 * event — is one transaction (AD-7): it lands entire or not at all.
 */
export async function siteProfileApply(
  profileRuleSetId: string,
  siteId: string,
  by: string,
  reason: string,
): Promise<SiteProfileApplication> {
  const justification = reason?.trim() ?? ''
  if (justification === '') throw reasonRequired(profileRuleSetId, siteId)
  if ((siteId ?? '').trim() === '') {
    throw validationFailed(
      'site_id',
      'required',
      'apply needs the site the profile is being configured onto; without one the copied ' +
        'rules would target nobody at all',
      'يجب تحديد الموقع الذي يُسقط عليه النموذج',
      { profile_rule_set_id: profileRuleSetId },
    )
  }

  const ruleSets = createRuleSetService()
  const profile = await ruleSets.get(profileRuleSetId)

  // Retarget first, count first, refuse first. `retargetedRuleCount === 0` means no rule
  // in this set carries the placeholder — the set is not a site profile, or somebody
  // edited the token out of it — and copying it anyway would put rules that match
  // EVERY site into the system draft at site scope, where they outrank the system floor
  // for the whole estate (PD-32). That is the failure this endpoint exists to avoid, so
  // it is the one thing it will not do quietly.
  const copies = profile.rules.map((rule) => ({
    rule,
    targeting: retargetProfileTargeting(rule.targeting, siteId),
    retargeted: carriesProfileToken(rule.targeting),
  }))
  const retargetedRuleCount = copies.filter((copy) => copy.retargeted).length
  if (retargetedRuleCount === 0) {
    throw validationFailed(
      'targeting',
      'no_profile_placeholder',
      `no rule in rule set ${profileRuleSetId} carries the ${PROFILE_SITE_TOKEN} placeholder, ` +
        `so applying it would copy ${copies.length} rule(s) estate-wide instead of onto ` +
        `site ${siteId} (PD-32)`,
      'لا تحمل مجموعة القواعد المحددة أي قاعدة تحتوي على مرجع الموقع المطلوب',
      { profile_rule_set_id: profileRuleSetId, site_id: siteId, rule_count: copies.length },
    )
  }

  // The successor is a fork of what is RUNNING, not of the profile: the site's rules have
  // to arrive alongside the system floor every other site keeps resolving against, in one
  // set, or activating them would take the floor away from everybody else.
  const activeSystem = await ruleSets.activeFor(profile.legalEntityId, today())

  return inTransaction(async (tx) => {
    const draft = await ruleSets.fork(activeSystem.id, by)

    for (const copy of copies) {
      // `id: ''` asks saveRule for a fresh id: the copy and the profile's own rule
      // diverge from this moment and must never be confused (the same reason fork()
      // re-ids). `scopeLevel` is carried over from the source rule rather than recomputed,
      // so saveRule's `assertScopeMatches` still has something to disagree with — a
      // profile rule that lost its site-ness in the rewrite fails loudly here instead of
      // landing at the wrong rung of the scope chain.
      await ruleSets.saveRule(draft.id, {
        id: '',
        kind: copy.rule.kind,
        targeting: copy.targeting,
        priority: copy.rule.priority,
        scopeLevel: copy.rule.scopeLevel,
        templateId: copy.rule.templateId,
        parameters: copy.rule.parameters,
        notes: copy.rule.notes,
      }, by)
    }

    // Point the site's own `profile_id` at the profile it was configured from
    // (E2E-R02-001). Until now `site.profile_id` was only ever written at site CREATE,
    // so a site that already existed could never be given one (Run 02's ATR stayed
    // null). The catalogue row is found by the rule set the caller resolved; a
    // missing row leaves `profile_id` untouched rather than nulling it.
    const { rows: assigned } = await tx.query<{ profile_id: string | null }>(
      `UPDATE site
          SET profile_id = sp.id
         FROM site_profile sp
        WHERE sp.rule_set_id = $1 AND site.id = $2
        RETURNING site.profile_id`,
      [profileRuleSetId, siteId],
    )
    const siteProfileId = assigned[0]?.profile_id ?? null

    // The entity is the DRAFT: that is the row that came into existence, and naming it
    // `site_profile` while carrying a `rule_set` id would be a small lie any later join
    // gets wrong. Which profile and which site it came from are facts ABOUT that draft,
    // so they travel in `after` — where a reader looking at «من طبّق الفوسفات على أي
    // موقع» finds them, alongside the reason.
    await createAuditWriter().write({
      actorId: by,
      legalEntityId: draft.legalEntityId,
      actorRole: null,
      realm: 'staff',
      entityType: 'rule_set',
      entityId: draft.id,
      action: 'apply',
      before: null,
      after: {
        profile_rule_set_id: profileRuleSetId,
        profile_id: siteProfileId,
        site_id: siteId,
        forked_from_id: activeSystem.id,
        version: draft.version,
        copied_rule_count: copies.length,
        retargeted_rule_count: retargetedRuleCount,
      },
      reason: justification,
      reasonCodeId: null,
      ip: null,
      station: null,
      requestId: null,
    })

    return { ruleSetId: draft.id, siteId, retargetedRuleCount }
  })
}
