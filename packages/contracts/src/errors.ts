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
  /** A payload failed its schema — targeting, parameters, scope_level. 422 with per-field details. */
  ValidationFailed: 'ValidationFailed',
  /** activate() while a completeness WARNING is still unacknowledged. 409. */
  WarningsUnacknowledged: 'WarningsUnacknowledged',
  /** Wrong login or password. 401 — deliberately indistinguishable between the two. */
  InvalidCredentials: 'InvalidCredentials',
  /** Too many failed attempts; the account is locked until `details.locked_until`. 429. */
  AccountLocked: 'AccountLocked',
  /** The session row is revoked or expired. 401. */
  SessionInvalid: 'SessionInvalid',

  // ---------------------------------------------------------------- phase 1
  //
  // Every one of these is a refusal a gate row asserts on by CODE, so they belong in
  // the union rather than in each module's own string constant: `DomainError`'s
  // constructor takes a `DomainErrorCode`, and a code outside it can only be thrown by
  // casting — which is how two modules end up spelling one refusal two ways.

  /**
   * `POST /persons` with a national id a live person already holds. 409, carrying the
   * existing person's id in `details.candidate_person_id`.
   *
   * It OFFERS a merge candidate and never merges: two records sharing a national id are
   * evidence, and a machine may present evidence and may not reach a verdict (INV-8).
   * Case A5 is the other half of the same rule — two men with the identical NAME and
   * different national ids are two men, and nothing may propose joining them.
   */
  DuplicateNationalId: 'DuplicateNationalId',
  /**
   * A bulk commit whose preview hash no longer matches what the server would compute.
   * 409 (CONVENTIONS §4: no bulk change without a preview).
   *
   * The operator approved 452 new people and 4 duplicates; if the population moved
   * underneath that screen, applying it anyway would create something nobody looked at.
   * A bulk action that applies something other than what was previewed is worse than one
   * that fails.
   */
  PreviewStale: 'PreviewStale',
  /** A user editing their own roles, scopes or field visibility. 409 (spec §2.5). */
  SelfGrant: 'SelfGrant',
  /**
   * The session is valid and the principal may not do this. 403, never 401.
   *
   * A 401 here would send an honest client into a login loop it can never win: logging
   * in again produces the same principal and the same refusal. The distinction is the
   * difference between "who are you" and "not you".
   */
  PermissionDenied: 'PermissionDenied',
  /**
   * An in-place edit of a dated row whose validity has already begun. 409.
   *
   * A commercial contract that has started, an ACTIVE price list, an employment contract
   * whose rate is being changed without an effective date (case A8's undated memo, case
   * A9's hand-written 20 against a contract that says 40). The answer is always the same
   * shape — a successor row, a clone, or an override — and never a mutation of the row
   * the last invoice was raised under.
   */
  DatedRowStarted: 'DatedRowStarted',
  /** A new reference to an archived lookup row. 409 — the row stays, the reference does not. */
  ArchivedReference: 'ArchivedReference',
  /**
   * Two person files that cannot be made into one. 409, naming the entity and the rows.
   *
   * Merging repoints every row of the merged man at the survivor, and some of those rows
   * are governed by exclusion constraints that were written about ONE person: both men
   * holding a contract at the same (site, department, job title) over overlapping dates,
   * two open disbursement profiles, the same tag over overlapping periods. Repointing makes
   * the two rows collide, and the database refuses — correctly, because the collision is a
   * real question («which of these two postings is the man's?») that a merge cannot answer.
   *
   * It exists so that question reaches the operator as a refusal that NAMES the rows,
   * instead of as the raw constraint failure a 500 renders. E-5's preview already reports
   * these under `conflicts`; this is what happens when somebody merges anyway.
   */
  MergeConflict: 'MergeConflict',
  /**
   * `resolve()` found more than one live identifier for a badge. 409, with every
   * candidate identifier id in `details`.
   *
   * Badge numbers are unique only within `(kind, scope, period)`, so a client badge and a
   * BioTime id can carry the same digits on one device. The punch is quarantined rather
   * than attributed to whichever row sorted first.
   */
  AmbiguousBadge: 'AmbiguousBadge',
} as const

/**
 * The per-field shape of a 422. One array, so a form can bind errors to inputs
 * without parsing prose: `details.fields = [{ path, code, message_ar, message_en }]`.
 */
export type FieldError = {
  /** Dotted path into the submitted payload, e.g. `targeting.all.0.attr`, `parameters.salary`. */
  path: string
  code: string
  message_ar: string
  message_en: string
}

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
 *
 * The two ids are sorted ascending (PD-25). That is a presentation decision, not a
 * precedence one: the message has to be reproducible in a test, a log line and a
 * screenshot, and two runs naming the same pair in different orders look like two
 * different faults. Nothing anywhere may read the order as "the winner".
 */
export class AmbiguousRuleResolution extends DomainError {
  constructor(args: { kind: string; subject: Record<string, unknown>; rules: [string, string] }) {
    const rules = [...args.rules].sort() as [string, string]
    super({
      code: DOMAIN_ERROR_CODES.AmbiguousRuleResolution,
      status: 409,
      messageAr: `قاعدتان متساويتان في النطاق والأولوية لنوع ${args.kind} — لا يمكن الترجيح`,
      messageEn:
        `two rules tie on (scope_level, priority) for kind ${args.kind}; ` +
        'resolution halts rather than picking one',
      details: { kind: args.kind, subject: args.subject, rules },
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
