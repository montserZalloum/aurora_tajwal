/**
 * The error envelope and the domain halts (CONVENTIONS §4, PRD §4.2).
 *
 * One envelope for every failure: `{ code, message_ar, message_en, details, trace_id }`.
 * Two of these are not errors in the ordinary sense but HALTS — the system refusing
 * to guess. `AmbiguousRuleResolution` is the important one: when two rules match a
 * subject at the same scope and priority, the engine stops and names both. It does
 * not fall back to the lower rule id. Ever. A tie-break that picks a winner produces
 * a number that is stable, plausible, and arbitrary — which is worse than a failure,
 * because nobody investigates a number that looks fine.
 */

export type ErrorEnvelope = {
  code: string
  message_ar: string
  message_en: string
  details?: Record<string, unknown>
  trace_id?: string
}

export const DOMAIN_ERROR_CODES = {
  /** Two rules tie on (scope_level, priority). 409, with both rule ids in details. */
  AmbiguousRuleResolution: 'AmbiguousRuleResolution',
  /** No rule of this kind matches the subject. 409 — a gap, not a default. */
  NoRuleResolves: 'NoRuleResolves',
  /** activate() without a dry-run report for the current version hash. 409. */
  DryRunRequired: 'DryRunRequired',
  /** activate() with a completeness report that still has errors. 409. */
  CompletenessErrors: 'CompletenessErrors',
  /** activate() by the same account that authored the set, when another exists. 409. */
  AuthorActivatorSame: 'AuthorActivatorSame',
  /** A write against a rule set that is no longer a draft. 409 (INV-15). */
  RuleSetFrozen: 'RuleSetFrozen',
  /** A repository call made without a ScopeContext. 500 — a bug, surfaced loudly. */
  MissingScopeContext: 'MissingScopeContext',
  /** A sensitive action attempted without a reason. 422. */
  ReasonRequired: 'ReasonRequired',
  /** Same Idempotency-Key, different request body. 422. */
  IdempotencyKeyConflict: 'IdempotencyKeyConflict',
} as const

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[keyof typeof DOMAIN_ERROR_CODES]

export class DomainError extends Error {
  readonly code: DomainErrorCode
  readonly status: number
  readonly messageAr: string
  readonly details: Record<string, unknown>

  constructor(args: {
    code: DomainErrorCode
    status: number
    messageAr: string
    messageEn: string
    details?: Record<string, unknown>
  }) {
    super(args.messageEn)
    this.name = args.code
    this.code = args.code
    this.status = args.status
    this.messageAr = args.messageAr
    this.details = args.details ?? {}
  }

  toEnvelope(traceId?: string): ErrorEnvelope {
    return {
      code: this.code,
      message_ar: this.messageAr,
      message_en: this.message,
      details: this.details,
      ...(traceId ? { trace_id: traceId } : {}),
    }
  }
}

/**
 * The halt. `details.rules` carries BOTH rule ids and `details.subject` the vector
 * that matched them, because the person who has to fix this needs to know which two
 * rules and for whom — not that "a conflict occurred".
 */
export class AmbiguousRuleResolution extends DomainError {
  constructor(args: { kind: string; subject: Record<string, unknown>; rules: [string, string] }) {
    super({
      code: DOMAIN_ERROR_CODES.AmbiguousRuleResolution,
      status: 409,
      messageAr: `قاعدتان متساويتان في النطاق والأولوية لنوع ${args.kind} — لا يمكن الترجيح`,
      messageEn:
        `two rules tie on (scope_level, priority) for kind ${args.kind}; ` +
        'resolution halts rather than picking one',
      details: { kind: args.kind, subject: args.subject, rules: args.rules },
    })
  }
}

export class NoRuleResolves extends DomainError {
  constructor(args: { kind: string; subject: Record<string, unknown> }) {
    super({
      code: DOMAIN_ERROR_CODES.NoRuleResolves,
      status: 409,
      messageAr: `لا توجد قاعدة من نوع ${args.kind} تنطبق على هذه الفئة`,
      messageEn: `no rule of kind ${args.kind} matches the subject`,
      details: { kind: args.kind, subject: args.subject },
    })
  }
}
